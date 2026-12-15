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
  durationTicks: 2;
  entryCandidate: SmartTraderEntryDigit | null;
  contractType: 'DIGITOVER';
  contractBarrier: 3;
  marketRegime: ReturnType<typeof analyzeRegime>;
  candidates: SmartTraderCandidateEvidence[];
  reason: string;
  disclaimer: 'Illustrative strategy evaluation — not a live signal. It is educational analysis only, not a prediction, trade instruction, or authorization to place an order.';
};

const DISCLAIMER: SmartTraderLayeredEvaluation['disclaimer'] =
  'Illustrative strategy evaluation — not a live signal. It is educational analysis only, not a prediction, trade instruction, or authorization to place an order.';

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
    .map((sample, index) => ({ entry: sample, expiry: samples[index + 2] }))
    .filter(pair => pair.entry.digit === digit && !!pair.expiry);
  const expiryWins = expiryTransitions.filter(pair => pair.expiry.digit > 3).length;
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
): DurationEvidence {
  return evaluateDurationOutOfSample(samples, 2, 3, 'DIGITOVER', digit);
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
}): SmartTraderLayeredEvaluation {
  const fetched = runSmartTraderFetchLayer(input.samples, input.nowEpochSeconds);
  const marketRegime = runSmartTraderMarketLayer(fetched.samples);
  const base = {
    authorization: 'NONE' as const,
    symbol: input.symbol,
    durationTicks: 2 as const,
    contractType: 'DIGITOVER' as const,
    contractBarrier: 3 as const,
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
  const candidates = SMART_TRADER_ENTRY_DIGITS.map(digit => {
    const repetition = runSmartTraderRepetitionLayer(fetched.samples, digit);
    const statistical = runSmartTraderStatisticalLayer(fetched.samples, digit);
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
  }).filter(candidate =>
    candidate.occurrences >= 40 &&
    candidate.patternAgreement &&
    candidate.statistical.trainObservations >= 60 &&
    candidate.statistical.validationObservations >= 20 &&
    candidate.statistical.testObservations >= 20 &&
    candidate.statistical.validated &&
    candidate.statistical.lowerBound > breakEvenProbability &&
    candidate.expectedNet > 0,
  ).sort((a, b) =>
    b.statistical.lowerBound - a.statistical.lowerBound ||
    b.expectedNet - a.expectedNet ||
    b.statistical.testObservations - a.statistical.testObservations,
  );
  if (!candidates.length) return noSetup('No candidate from digits 3–9 cleared candidate-conditioned holdout, regime, proposal break-even and positive expected-value checks.');
  return {
    ...base, status: 'READY', decision: 'ILLUSTRATIVE_EVALUATION',
    entryCandidate: candidates[0].digit, candidates,
    reason: 'Candidate ranked from independent 2-tick holdout evidence, repetition statistics, regime status and the fresh proposal break-even threshold. No trade authorization is produced.',
  };
}
