import type { TickSample } from '../engine';
import { analyzeRegime, evaluateDurationOutOfSample, type DurationEvidence } from './analytics';

export const SMART_TRADER_ENTRY_DIGITS = [3, 4, 5, 6, 7, 8, 9] as const;
export type SmartTraderEntryDigit = typeof SMART_TRADER_ENTRY_DIGITS[number];
export type SmartTraderLayerStatus = 'READY' | 'INSUFFICIENT' | 'REJECTED';
export type SmartTraderCandidateEvidence = {
  digit: SmartTraderEntryDigit;
  occurrences: number;
  recentOccurrences: number;
  longestRecentRun: number;
  repetitionRate: number;
  statistical: DurationEvidence;
  breakEvenProbability: number;
  expectedNet: number;
};
export type SmartTraderLayeredEvaluation = {
  status: SmartTraderLayerStatus;
  decision: 'ILLUSTRATIVE_EVALUATION' | 'NO_QUALIFYING_SETUP';
  authorization: 'NONE';
  symbol: string;
  durationTicks: 1;
  entryCandidate: SmartTraderEntryDigit | null;
  contractType: 'DIGITOVER';
  contractBarrier: 2 | 3;
  marketRegime: ReturnType<typeof analyzeRegime>;
  candidates: SmartTraderCandidateEvidence[];
  reason: string;
  disclaimer: 'Illustrative strategy evaluation — not a live signal. It is educational analysis only, not a prediction, trade instruction, or authorization to place an order.';
};

const DISCLAIMER: SmartTraderLayeredEvaluation['disclaimer'] =
  'Illustrative strategy evaluation — not a live signal. It is educational analysis only, not a prediction, trade instruction, or authorization to place an order.';

function wilsonLowerBound(wins: number, observations: number): number {
  if (observations <= 0) return 0;
  const z = 1.96, p = wins / observations, z2 = z * z;
  const denominator = 1 + z2 / observations;
  const centre = p + z2 / (2 * observations);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * observations)) / observations);
  return Math.max(0, (centre - margin) / denominator);
}

/**
 * Select one candidate using training/validation evidence only. The untouched
 * test partition is consulted only after selection; if that candidate fails
 * its holdout, the engine stands aside instead of shopping the test set for a
 * different winner.
 */
export function selectSmartTraderCandidate(
  evidence: Partial<Record<SmartTraderEntryDigit, DurationEvidence>> | null,
): { digit: SmartTraderEntryDigit; evidence: DurationEvidence } | null {
  if (!evidence) return null;
  const ranked = SMART_TRADER_ENTRY_DIGITS
    .map(digit => ({ digit, evidence: evidence[digit] }))
    .filter((item): item is { digit: SmartTraderEntryDigit; evidence: DurationEvidence } => {
      const value = item.evidence;
      if (!value || value.trainObservations < 60 || value.validationObservations < 20 ||
          !Number.isFinite(value.validationWinRate) || value.validationWinRate < 0 ||
          value.validationWinRate > 1) return false;
      const validationWins = Math.round(value.validationWinRate * value.validationObservations);
      return wilsonLowerBound(validationWins, value.validationObservations) > 0.5;
    })
    .map(item => ({
      ...item,
      validationLowerBound: wilsonLowerBound(
        Math.round(item.evidence.validationWinRate * item.evidence.validationObservations),
        item.evidence.validationObservations,
      ),
    }))
    .sort((a, b) =>
      b.validationLowerBound - a.validationLowerBound ||
      b.evidence.validationWinRate - a.evidence.validationWinRate ||
      b.evidence.trainWinRate - a.evidence.trainWinRate ||
      b.evidence.validationObservations - a.evidence.validationObservations ||
      a.digit - b.digit,
    );
  const selected = ranked[0];
  if (!selected || !selected.evidence.validated ||
      selected.evidence.testObservations < 20 ||
      !Number.isFinite(selected.evidence.lowerBound) ||
      selected.evidence.lowerBound <= 0.5) return null;
  return { digit: selected.digit, evidence: selected.evidence };
}

/**
 * Fetch layer adapter: consumes samples supplied by the existing canonical
 * SharedMarketFeedClient/scanner. It deliberately opens no WebSocket of its own.
 */
export function runSmartTraderFetchLayer(samples: TickSample[], nowEpochSeconds: number) {
  const valid = samples.filter(sample =>
    Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9 &&
    Number.isFinite(sample.epoch) && sample.epoch > 0 &&
    Number.isFinite(sample.quote) && Number(sample.quote) > 0,
  ).sort((a, b) => a.epoch - b.epoch);
  const deduplicated = valid.filter((sample, index) =>
    index === 0 || sample.epoch > valid[index - 1].epoch,
  ).slice(-600);
  const latest = deduplicated[deduplicated.length - 1] ?? null;
  const fresh = !!latest && Number.isFinite(nowEpochSeconds) &&
    nowEpochSeconds - latest.epoch >= 0 && nowEpochSeconds - latest.epoch <= 2;
  return { samples: deduplicated, latest, fresh, sampleCount: deduplicated.length };
}

/** Repetition-pattern layer: reports candidate-specific repeats and streaks. */
export function runSmartTraderRepetitionLayer(
  samples: TickSample[],
  digit: SmartTraderEntryDigit,
  barrier = 3,
) {
  const recent = samples.slice(-200);
  let longestRun = 0;
  let currentRun = 0;
  for (const sample of recent) {
    currentRun = sample.digit === digit ? currentRun + 1 : 0;
    longestRun = Math.max(longestRun, currentRun);
  }
  const occurrences = samples.filter(sample => sample.digit === digit).length;
  const recentOccurrences = recent.filter(sample => sample.digit === digit).length;
  const expiryTransitions = samples.slice(0, Math.max(0, samples.length - 2))
    .map((sample, index) => ({ entry: sample, expiry: samples[index + 1] }))
    .filter(pair => pair.entry.digit === digit && !!pair.expiry);
  const expiryWins = expiryTransitions.filter(pair => pair.expiry.digit > (input.barrier ?? 3)).length;
  return {
    digit, occurrences, recentOccurrences, longestRecentRun: longestRun,
    repetitionRate: recent.length ? recentOccurrences / recent.length : 0,
    transitionCount: expiryTransitions.length,
    transitionWinRate: expiryTransitions.length ? expiryWins / expiryTransitions.length : 0,
  };
}

/** Statistical layer evaluates each entry digit against the 2-tick expiry outcome. */
export function runSmartTraderStatisticalLayer(
  samples: TickSample[],
  digit: SmartTraderEntryDigit,
  barrier = 3,
): DurationEvidence {
  return evaluateDurationOutOfSample(samples, 1, barrier, 'DIGITOVER', digit);
}

/** Volatility/index layer is descriptive and never authorizes execution. */
export function runSmartTraderMarketLayer(samples: TickSample[]) {
  return analyzeRegime(samples);
}

/**
 * Consensus layer: a candidate must pass independent holdout evidence,
 * have enough candidate-conditioned observations, and meet proposal EV.
 * The candidate digit is never reused as the contract barrier.
 */
export function evaluateSmartTraderLayers(input: {
  symbol: string;
  samples: TickSample[];
  nowEpochSeconds: number;
  stake: number;
  payout: number;
  barrier?: 2 | 3;
}): SmartTraderLayeredEvaluation {
  const fetched = runSmartTraderFetchLayer(input.samples, input.nowEpochSeconds);
  const marketRegime = runSmartTraderMarketLayer(fetched.samples);
  const base = {
    authorization: 'NONE' as const,
    symbol: input.symbol,
    durationTicks: 1 as const,
    contractType: 'DIGITOVER' as const,
    contractBarrier: (input.barrier ?? 3) as 2 | 3,
    marketRegime,
    candidates: [] as SmartTraderCandidateEvidence[],
    disclaimer: DISCLAIMER,
  };
  const noSetup = (reason: string): SmartTraderLayeredEvaluation => ({
    ...base, status: 'REJECTED', decision: 'NO_QUALIFYING_SETUP',
    entryCandidate: null, reason,
  });
  if (!/^[A-Z0-9_]{2,30}$/.test(input.symbol)) return noSetup('Invalid market symbol.');
  if (!fetched.fresh) return noSetup('Canonical market feed has no fresh live tick.');
  if (fetched.sampleCount < 300) return {
    ...base, status: 'INSUFFICIENT', decision: 'NO_QUALIFYING_SETUP',
    entryCandidate: null, reason: 'At least 300 clean observations are required for independent validation.',
  };
  if (marketRegime.regime !== 'FAVOURABLE') return noSetup('Volatility/regime layer did not approve the current market conditions.');
  if (!Number.isFinite(input.stake) || input.stake <= 0 ||
      !Number.isFinite(input.payout) || input.payout <= input.stake) {
    return noSetup('A valid fresh Deriv proposal is required before proposal break-even and expected value can be evaluated.');
  }
  const breakEvenProbability = input.stake / input.payout;
  // Candidate ranking and repetition-pattern agreement use only the first
  // 80% of the chronological sample. The final 20% is a single untouched
  // confirmation set for the one candidate selected before it is inspected.
  const selectionSamples = fetched.samples.slice(0, Math.floor(fetched.samples.length * 0.8));
  const candidates = SMART_TRADER_ENTRY_DIGITS.map(digit => {
    const repetition = runSmartTraderRepetitionLayer(selectionSamples, digit, input.barrier ?? 3);
    const statistical = runSmartTraderStatisticalLayer(fetched.samples, digit, input.barrier ?? 3);
    const expectedNet = statistical.testWinRate * (input.payout - input.stake) -
      (1 - statistical.testWinRate) * input.stake;
    return {
      digit, occurrences: repetition.occurrences,
      recentOccurrences: repetition.recentOccurrences,
      longestRecentRun: repetition.longestRecentRun,
      repetitionRate: repetition.repetitionRate,
      statistical, breakEvenProbability, expectedNet,
      patternAgreement: repetition.transitionCount >= 40 && repetition.transitionWinRate >= 0.50,
    };
  });
  const selectable = candidates.filter(candidate =>
    candidate.occurrences >= 40 &&
    candidate.patternAgreement &&
    candidate.statistical.trainObservations >= 60 &&
    candidate.statistical.validationObservations >= 20,
  );
  const evidenceByDigit = Object.fromEntries(selectable.map(candidate => [
    candidate.digit, candidate.statistical,
  ])) as Partial<Record<SmartTraderEntryDigit, DurationEvidence>>;
  const selected = selectSmartTraderCandidate(evidenceByDigit);
  const selectedCandidate = selected
    ? selectable.find(candidate => candidate.digit === selected.digit)
    : undefined;
  if (!selectedCandidate ||
      selectedCandidate.statistical.lowerBound <= breakEvenProbability ||
      selectedCandidate.expectedNet <= 0) {
    return noSetup('The validation-selected candidate did not clear its untouched test holdout, proposal break-even and positive expected-value checks. No alternative candidate is selected from test results.');
  }
  return {
    ...base, status: 'READY', decision: 'ILLUSTRATIVE_EVALUATION',
    entryCandidate: selectedCandidate.digit, candidates: [selectedCandidate],
    reason: 'Candidate selected from training/validation evidence, then independently confirmed on the untouched test holdout, repetition, regime and fresh proposal break-even. No trade authorization is produced.',
  };
}
