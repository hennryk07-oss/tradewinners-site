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

/**
 * Flash Digit Matches background intelligence.
 * The 0–100 value is a heuristic signal-strength score, NOT the probability
 * that a digit will appear on the next independent Deriv tick.
 */
export function analyzeFlashDigitMatches(samples: TickSample[], threshold = 80): DigitMatchAnalysis {
  const clean = samples
    .filter(item => Number.isInteger(item.digit) && item.digit >= 0 && item.digit <= 9 && Number.isFinite(item.epoch))
    .sort((a, b) => a.epoch - b.epoch)
    .slice(-1200);
  if (clean.length < 120) {
    return { selected: null, scores: [], threshold, reason: 'Collecting at least 120 live and historical ticks for the digit analysis layers.' };
  }

  // Data Analysis + Digit Processing + Digit Processor.
  const recent = clean.slice(-120);
  const prior = clean.slice(-600, -120);
  const latestDigit = recent[recent.length - 1].digit;
  const priorByDigit = new Map<number, number[]>();
  for (let i = 0; i < clean.length - 1; i++) {
    const next = clean[i + 1].digit;
    const list = priorByDigit.get(clean[i].digit) ?? [];
    list.push(next);
    priorByDigit.set(clean[i].digit, list);
  }

  const scores: DigitMatchScore[] = [];
  for (let digit = 0; digit <= 9; digit++) {
    // Digit Recognition + Repetition Patterns Engine.
    const recentCount = recent.filter(item => item.digit === digit).length;
    const priorCount = prior.filter(item => item.digit === digit).length;
    const recentRate = recentCount / recent.length;
    const priorRate = prior.length ? priorCount / prior.length : 0.1;
    const frequencyScore = clamp(50 + (recentRate - priorRate) * 500, 0, 100);

    // Repetition score measures recent clusters, not a guaranteed repeat.
    let longestRun = 0, run = 0;
    for (const item of recent) {
      run = item.digit === digit ? run + 1 : 0;
      longestRun = Math.max(longestRun, run);
    }
    const repetitionScore = clamp(longestRun * 24 + Math.max(0, recentCount - 12) * 2, 0, 100);

    // Digit-Picker Algorithms Engine: conditional transitions from the latest digit.
    const transitions = priorByDigit.get(latestDigit) ?? [];
    const transitionCount = transitions.length;
    const transitionRate = transitionCount
      ? transitions.filter(value => value === digit).length / transitionCount
      : 0.1;
    const transitionScore = clamp(50 + (transitionRate - 0.1) * 500, 0, 100);

    // Sniper Target Analysis: recency is a ranking feature, not a forecast.
    const lastIndex = clean.map(item => item.digit).lastIndexOf(digit);
    const ticksSinceSeen = lastIndex < 0 ? clean.length : clean.length - 1 - lastIndex;
    const recencyScore = clamp(100 - Math.abs(ticksSinceSeen - 8) * 5, 0, 100);

    // Metrics Engine: agreement across independent diagnostic layers.
    const confidenceScore = Math.round(
      repetitionScore * 0.30 +
      transitionScore * 0.30 +
      frequencyScore * 0.25 +
      recencyScore * 0.15
    );
    scores.push({
      digit, confidenceScore, observedHitRate: recentRate,
      repetitionScore: Math.round(repetitionScore),
      transitionScore: Math.round(transitionScore),
      recencyScore: Math.round(recencyScore),
      frequencyScore: Math.round(frequencyScore),
      observations: recent.length,
    });
  }

  // Highest score wins; ties are deterministic and no digit is hard-coded.
  scores.sort((a, b) => b.confidenceScore - a.confidenceScore || a.digit - b.digit);
  const selected = scores[0]?.confidenceScore >= threshold ? scores[0] : null;
  return {
    selected, scores, threshold,
    reason: selected
      ? 'Digit ' + selected.digit + ' reached the ' + selected.confidenceScore + '/100 signal-strength threshold. This score is not a next-tick win probability.'
      : 'No digit reached the ' + threshold + '/100 signal-strength threshold. Continuing background analysis without forcing a trade.',
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
