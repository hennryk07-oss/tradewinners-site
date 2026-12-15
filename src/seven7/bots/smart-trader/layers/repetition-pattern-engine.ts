/**
 * SEVEN 7 Smart Trader — repetition-pattern analysis layer.
 *
 * Repetition and streak measurements describe observed history only. They are
 * not evidence that a digit is due, and this module cannot emit a trade signal.
 */

export type DigitObservation = { digit: number; epoch: number; sequence: number };

export type RepetitionPatternSnapshot = {
  sampleCount: number;
  repeatedAdjacentPairs: number;
  longestSameDigitRun: number;
  repeatedDigitCounts: Record<string, number>;
  lastObservedDigit: number | null;
  lastObservedEpoch: number | null;
};

export function analyzeRepetitionPatterns(
  observations: DigitObservation[],
  maximumWindow = 500,
): RepetitionPatternSnapshot {
  const window = observations.slice(-Math.max(1, Math.floor(maximumWindow)));
  const counts: Record<string, number> = {};
  let repeatedAdjacentPairs = 0;
  let longestSameDigitRun = 0;
  let currentRun = 0;
  let previous: number | null = null;

  for (const item of window) {
    if (!Number.isInteger(item.digit) || item.digit < 0 || item.digit > 9) continue;
    counts[String(item.digit)] = (counts[String(item.digit)] ?? 0) + 1;
    if (item.digit === previous) {
      repeatedAdjacentPairs += 1;
      currentRun += 1;
    } else {
      currentRun = 1;
    }
    longestSameDigitRun = Math.max(longestSameDigitRun, currentRun);
    previous = item.digit;
  }

  const last = [...window].reverse().find(item =>
    Number.isInteger(item.digit) && item.digit >= 0 && item.digit <= 9
  );

  return {
    sampleCount: window.length,
    repeatedAdjacentPairs,
    longestSameDigitRun,
    repeatedDigitCounts: counts,
    lastObservedDigit: last?.digit ?? null,
    lastObservedEpoch: last?.epoch ?? null,
  };
}
