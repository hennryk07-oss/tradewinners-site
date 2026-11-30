import type { TickSample } from '../engine';

export type DigitMatchScore = {
  digit: number;
  confidenceScore: number;
  observedHitRate: number;
  repetitionScore: number;
  transitionScore: number;
  recencyScore: number;
  frequencyScore: number;
  observations: number;
};

export type DigitMatchAnalysis = {
  selected: DigitMatchScore | null;
  scores: DigitMatchScore[];
  threshold: number;
  reason: string;
};

type DigitFeatures = {
  digit: number;
  observedHitRate: number;
  repetitionScore: number;
  transitionScore: number;
  recencyScore: number;
  frequencyScore: number;
  observations: number;
};

export const FLASH_DIGIT_MATCH_MINIMUM_TICKS = 30;
export const FLASH_DIGIT_MATCH_SIGNAL_THRESHOLD = 65;
const MINIMUM_TICKS = FLASH_DIGIT_MATCH_MINIMUM_TICKS;
const MAX_TICKS = 1200;

/** Digit Processing Engine: sanitize, order and bound the incoming tick stream. */
function runDigitProcessingEngine(samples: TickSample[]): TickSample[] {
  return samples
    .filter(item => Number.isInteger(item.digit) && item.digit >= 0 && item.digit <= 9 && Number.isFinite(item.epoch))
    .sort((a, b) => a.epoch - b.epoch)
    .slice(-MAX_TICKS);
}

type DigitTickWindow = { recent: TickSample[]; prior: TickSample[]; latestDigit: number };

/** Digit Processor Engine: split the validated stream into bounded analysis windows. */
function runDigitProcessorEngine(samples: TickSample[]): DigitTickWindow {
  const recent = samples.slice(-120);
  return { recent, prior: samples.slice(-600, -120), latestDigit: recent[recent.length - 1].digit };
}

/** Data Analysis Engine: derive the baseline and current observation windows. */
function runDataAnalysisEngine(window: DigitTickWindow, counts: Map<number, number>): { recentRate: Map<number, number>; priorRate: Map<number, number> } {
  const recentRate = new Map<number, number>();
  const priorRate = new Map<number, number>();
  for (let digit = 0; digit <= 9; digit++) {
    recentRate.set(digit, (counts.get(digit) ?? 0) / window.recent.length);
    priorRate.set(digit, window.prior.length ? window.prior.filter(item => item.digit === digit).length / window.prior.length : 0.1);
  }
  return { recentRate, priorRate };
}

/** Digit Recognition Engine: count each observed digit in the recent window. */
function runDigitRecognitionEngine(recent: TickSample[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (let digit = 0; digit <= 9; digit++) counts.set(digit, 0);
  for (const sample of recent) counts.set(sample.digit, (counts.get(sample.digit) ?? 0) + 1);
  return counts;
}

/** Repetition Detection Engine: measure observed runs for each candidate digit. */
function runRepetitionDetectionEngine(recent: TickSample[]): Map<number, number> {
  const runs = new Map<number, number>();
  const longest = new Map<number, number>();
  for (let digit = 0; digit <= 9; digit++) { runs.set(digit, 0); longest.set(digit, 0); }
  let currentDigit = -1;
  let currentRun = 0;
  for (const sample of recent) {
    currentRun = sample.digit === currentDigit ? currentRun + 1 : 1;
    currentDigit = sample.digit;
    longest.set(currentDigit, Math.max(longest.get(currentDigit) ?? 0, currentRun));
  }
  for (let digit = 0; digit <= 9; digit++) {
    const count = recent.filter(sample => sample.digit === digit).length;
    // Repetition is a concentration warning, not a reason to keep betting the same digit.
    runs.set(digit, clamp(100 - (longest.get(digit) ?? 0) * 18 - Math.max(0, count - 12) * 2, 0, 100));
  }
  return runs;
}

/** Digit Prediction Engine: estimate empirical next-digit transitions from the latest digit.
 * This is historical conditional frequency, not a prediction guarantee. */
function runDigitPredictionEngine(samples: TickSample[], latestDigit: number): Map<number, number> {
  const transitions = new Map<number, number>();
  for (let digit = 0; digit <= 9; digit++) transitions.set(digit, 0);
  let observations = 0;
  for (let index = 0; index < samples.length - 1; index++) {
    if (samples[index].digit !== latestDigit) continue;
    transitions.set(samples[index + 1].digit, (transitions.get(samples[index + 1].digit) ?? 0) + 1);
    observations++;
  }
  const scores = new Map<number, number>();
  for (let digit = 0; digit <= 9; digit++) {
    const rate = observations >= 20
      ? ((transitions.get(digit) ?? 0) + 1) / (observations + 10)
      : 0.1;
    scores.set(digit, clamp(50 + (rate - 0.1) * 250, 0, 100));
  }
  return scores;
}

/** Digit Picker Algorithms Engine: rank frequency, repetition, transitions and recency. */
function runDigitPickerAlgorithmsEngine(samples: TickSample[]): DigitFeatures[] {
  const window = runDigitProcessorEngine(samples);
  const { recent, latestDigit } = window;
  const counts = runDigitRecognitionEngine(recent);
  const dataAnalysis = runDataAnalysisEngine(window, counts);
  const repetitions = runRepetitionDetectionEngine(recent);
  const transitions = runDigitPredictionEngine(samples, latestDigit);
  const features: DigitFeatures[] = [];
  for (let digit = 0; digit <= 9; digit++) {
    const recentRate = dataAnalysis.recentRate.get(digit) ?? 0;
    const priorRate = dataAnalysis.priorRate.get(digit) ?? 0.1;
    // Avoid chasing a digit merely because it has appeared unusually often in the recent window.
    const frequencyScore = clamp(50 + (priorRate - recentRate) * 250, 0, 100);
    const lastIndex = samples.map(item => item.digit).lastIndexOf(digit);
    const ticksSinceSeen = lastIndex < 0 ? samples.length : samples.length - 1 - lastIndex;
    const recencyScore = clamp(100 - Math.abs(ticksSinceSeen - 8) * 5, 0, 100);
    features.push({
      digit,
      observedHitRate: recentRate,
      repetitionScore: repetitions.get(digit) ?? 0,
      transitionScore: transitions.get(digit) ?? 50,
      recencyScore,
      frequencyScore,
      observations: recent.length,
    });
  }
  return features;
}

/** Metrics Engine: combine independent evidence layers into a 0–100 heuristic score. */
function runMetricsEngine(features: DigitFeatures[]): DigitMatchScore[] {
  return features.map(feature => ({
    ...feature,
    confidenceScore: Math.round(
      feature.repetitionScore * 0.15 +
      feature.transitionScore * 0.35 +
      feature.frequencyScore * 0.30 +
      feature.recencyScore * 0.20
    ),
    repetitionScore: Math.round(feature.repetitionScore),
    transitionScore: Math.round(feature.transitionScore),
    recencyScore: Math.round(feature.recencyScore),
    frequencyScore: Math.round(feature.frequencyScore),
  })).sort((a, b) => b.confidenceScore - a.confidenceScore || a.digit - b.digit);
}

/** Digit Selector Algorithm: choose the highest-ranked candidate without hard-coding a digit. */
function runDigitSelectorAlgorithm(scores: DigitMatchScore[], recentlySelected: ReadonlySet<number>): DigitMatchScore | null {
  return scores.find(score => !recentlySelected.has(score.digit)) ?? null;
}

/** Sniper Target Analysis Engine: apply the strict configured signal threshold. */
function runSniperTargetAnalysisEngine(candidate: DigitMatchScore | null, threshold: number): DigitMatchScore | null {
  return candidate && candidate.confidenceScore >= threshold ? candidate : null;
}

/** Digit Selection Engine: coordinate the selector algorithm and sniper target check. */
function runDigitSelectionEngine(scores: DigitMatchScore[], threshold: number, recentlySelected: ReadonlySet<number>): DigitMatchScore | null {
  return runSniperTargetAnalysisEngine(runDigitSelectorAlgorithm(scores, recentlySelected), threshold);
}

/**
 * Background Flash Digit Matches coordinator.
 * The 0–100 value is a heuristic signal-strength score, NOT the probability
 * that a digit will appear on the next independent Deriv tick.
 */
export function analyzeFlashDigitMatches(
  samples: TickSample[],
  threshold = FLASH_DIGIT_MATCH_SIGNAL_THRESHOLD,
  recentlySelectedDigits: readonly number[] = [],
): DigitMatchAnalysis {
  const clean = runDigitProcessingEngine(samples);
  if (clean.length < MINIMUM_TICKS) {
    return { selected: null, scores: [], threshold, reason: 'Collecting at least 30 live and historical ticks for fast background analysis.' };
  }
  const scores = runMetricsEngine(runDigitPickerAlgorithmsEngine(clean));
  const recentlySelected = new Set(recentlySelectedDigits.filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9));
  const selected = runDigitSelectionEngine(scores, threshold, recentlySelected);
  return {
    selected, scores, threshold,
    reason: selected
      ? 'Background analysis selected digit ' + selected.digit + ' at ' + selected.confidenceScore + '/100 signal strength. This is not a next-tick win probability.'
      : 'No unused digit reached the ' + threshold + '/100 signal-strength threshold. Background analysis continues without forcing a trade.',
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
