import { extractFinalDigit } from '@/trading/central-tick-intelligence';
import type { TickSample } from '../engine';

export type MarketRegime = 'FAVOURABLE' | 'NEUTRAL' | 'UNFAVOURABLE' | 'INSUFFICIENT';
export type DurationEvidence = {
  duration: 1 | 2 | 3;
  trainObservations: number;
  validationObservations: number;
  testObservations: number;
  testWins: number;
  trainWinRate: number;
  validationWinRate: number;
  testWinRate: number;
  lowerBound: number;
  validated: boolean;
};
export type RegimeAnalysis = {
  regime: MarketRegime;
  sampleCount: number;
  distributionDrift: number;
  volatilityRatio: number;
};

export function isEligibleDigit(digit: number, barrier = 2): boolean {
  return Number.isInteger(digit) && Number.isInteger(barrier) && barrier >= 0 && barrier <= 9 && digit > barrier && digit <= 9;
}

/** Extract the final displayed decimal digit using the instrument's pip precision. */
export function extractLastDigit(quote: number, pipSize: number): number {
  return extractFinalDigit(quote, pipSize) ?? -1;
}
function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function distribution(values: TickSample[]): number[] {
  const counts = Array(10).fill(0) as number[];
  values.forEach(sample => { if (sample.digit >= 0 && sample.digit <= 9) counts[sample.digit]++; });
  const total = values.length || 1;
  return counts.map(count => count / total);
}

/**
 * Describes recent stability/activity; it is not a forecast of the next digit.
 * Two disjoint chronological windows are compared to avoid counting the same
 * digit-distribution statistic multiple times in the entry score.
 */
export function analyzeRegime(samples: TickSample[]): RegimeAnalysis {
  if (samples.length < 100) return { regime: 'INSUFFICIENT', sampleCount: samples.length, distributionDrift: 1, volatilityRatio: 0 };
  const recent = samples.slice(-50);
  const prior = samples.slice(-100, -50);
  const a = distribution(prior), b = distribution(recent);
  const distributionDrift = a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / 2;
  const returns: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const previous = samples[i - 1].quote, current = samples[i].quote;
    if (Number.isFinite(previous) && Number.isFinite(current) && Number(previous) !== 0) {
      returns.push(Math.abs((Number(current) - Number(previous)) / Number(previous)));
    }
  }
  if (returns.length < 80) return { regime: 'INSUFFICIENT', sampleCount: samples.length, distributionDrift, volatilityRatio: 0 };
  const baseline = median(returns.slice(0, -40));
  const recentVolatility = median(returns.slice(-40));
  const volatilityRatio = baseline > 0 ? recentVolatility / baseline : (recentVolatility === 0 ? 1 : Number.POSITIVE_INFINITY);
  if (distributionDrift > 0.45 || volatilityRatio > 3.5) {
    return { regime: 'UNFAVOURABLE', sampleCount: samples.length, distributionDrift, volatilityRatio };
  }
  if (distributionDrift <= 0.25 && volatilityRatio <= 2) {
    return { regime: 'FAVOURABLE', sampleCount: samples.length, distributionDrift, volatilityRatio };
  }
  return { regime: 'NEUTRAL', sampleCount: samples.length, distributionDrift, volatilityRatio };
}

function wilsonLowerBound(wins: number, observations: number): number {
  if (observations <= 0) return 0;
  const z = 1.96, p = wins / observations, z2 = z * z;
  const denominator = 1 + z2 / observations;
  const centre = p + z2 / (2 * observations);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * observations)) / observations);
  return Math.max(0, (centre - margin) / denominator);
}

/**
 * Chronological 70/30 evaluation. The earlier segment is training evidence;
 * only the later untouched segment is used for the conservative live estimate.
 * Digit Over wins above its barrier; Digit Under wins strictly below its barrier.
 */
export function evaluateDurationOutOfSample(
  samples: TickSample[], duration: 1 | 2 | 3, barrier = 2, contractType: 'DIGITOVER' | 'DIGITUNDER' = 'DIGITOVER', entryDigit?: number,
): DurationEvidence {
  // Chronological 60/20/20 split: train, choose/confirm on validation, then
  // reserve the final untouched segment for the conservative live bound.
  const trainEnd = Math.floor(samples.length * 0.6);
  const validationEnd = Math.floor(samples.length * 0.8);
  let trainObservations = 0, trainWins = 0;
  let validationObservations = 0, validationWins = 0;
  let testObservations = 0, testWins = 0;
  for (let i = 0; i + duration < samples.length; i++) {
    // Keep every outcome wholly inside its own chronological partition. An
    // entry near a split boundary must not borrow its expiry tick from the
    // next partition, otherwise validation/test evidence leaks backwards.
    const partitionEnd = i < trainEnd ? trainEnd : i < validationEnd ? validationEnd : samples.length;
    if (i + duration >= partitionEnd) continue;
    const eligible = (digit: number) => contractType === 'DIGITOVER'
      ? isEligibleDigit(digit, barrier)
      : Number.isInteger(digit) && digit >= 0 && digit < barrier;
    if (entryDigit !== undefined ? samples[i].digit !== entryDigit : !eligible(samples[i].digit)) continue;
    const won = eligible(samples[i + duration].digit);
    if (i < trainEnd) { trainObservations++; if (won) trainWins++; }
    else if (i < validationEnd) { validationObservations++; if (won) validationWins++; }
    else { testObservations++; if (won) testWins++; }
  }
  const trainWinRate = trainObservations ? trainWins / trainObservations : 0;
  const validationWinRate = validationObservations ? validationWins / validationObservations : 0;
  const testWinRate = testObservations ? testWins / testObservations : 0;
  const lowerBound = wilsonLowerBound(testWins, testObservations);
  const validated = samples.length >= 300 && trainObservations >= 60 && validationObservations >= 20 &&
    testObservations >= 20 && (validationObservations + testObservations) >= 40 && lowerBound > 0.50 &&
    testWinRate >= validationWinRate - 0.15;
  return { duration, trainObservations, validationObservations, testObservations, testWins, trainWinRate, validationWinRate, testWinRate, lowerBound, validated };
}

export function scoreMarket(regime: RegimeAnalysis, evidence: DurationEvidence[]): number {
  if (regime.regime !== 'FAVOURABLE') return 0;
  const valid = evidence.filter(item => item.validated);
  if (!valid.length) return 0;
  // Either duration may qualify independently. Requiring both to pass the same
  // holdout threshold can strand the scanner even when one duration has sound
  // evidence. The execution layer still checks fresh quotes and conservative EV.
  return Math.round(Math.max(...valid.map(item => item.lowerBound)) * 100);
}
